import { i18n } from "@/shared/i18n/i18n";
import type { Attachment, Message, SheetVersion, SlideChanges } from "@/shared/types";
import { latestVersion, lineageOf, versionNumberOf } from "@/features/attachments/sheetVersions";
import { blocksOf, type ParsedChange } from "@/features/workspace/fileChanges";
import { type Slide, slidesOf } from "./presentations";
import { editAttachedPresentation, type NewSlide, type SlideEdit, type SlideEditError } from "./presentationStorage";

// Changes to an attached presentation make a new version of it, kept with the reply that made it, as with a
// spreadsheet: Rust adds the slides with the file's own layouts and changes text where it is, so the version keeps
// the template, pictures and formats. The user's file never changes.

const TAG = "nyra-slides";

// In the system message while the conversation has an attached presentation; in English, which models follow best
export const SLIDES_PROMPT = [
  "The user attached presentations to this conversation, shown slide by slide with their style. When the user asks " +
    "you to change one, Nyra doesn't overwrite their file: it makes a new version of it in the conversation, with " +
    "the same template, layouts, pictures and formats, which they can save. Do it with the blocks below, never by " +
    "running code or installing anything, and don't write a whole new presentation instead. After saying briefly " +
    "what you'll change, add the blocks at the end of your reply, naming the file as it was attached. Slide numbers " +
    "are those of the latest version, the one shown last, before any of these changes.",
  "To add slides, written as in a presentation: separated by lines of only ---, # Title and a line for the " +
    "subtitle for a cover or closing slide, # Title alone for a section, ## Title and bullets or short paragraphs " +
    "for content.",
  `<${TAG} file="name.pptx" action="add" after="5" like="1">`,
  "# Thank you",
  "Team name",
  `</${TAG}>`,
  "after is the slide they go after: 0 for the beginning, left out for the end. like is optional: a slide whose " +
    "layout the new ones take, such as the cover for a closing slide; without it Nyra picks the template's layout " +
    "for each kind. The template gives them its fonts, colors and background, so don't add any. Only text: no " +
    "tables, images or notes.",
  "To change text on a slide, a SEARCH/REPLACE pair for each change, with its lines exactly as shown. A SEARCH may " +
    "be part of a line, and the text keeps its format:",
  `<${TAG} file="name.pptx" action="edit" slide="2">`,
  "<<<<<<< SEARCH",
  "Sales 2023",
  "=======",
  "Sales 2024",
  ">>>>>>> REPLACE",
  `</${TAG}>`,
  `To delete slides: <${TAG} file="name.pptx" action="delete" slides="4, 6"></${TAG}>`,
  `To move one to another place: <${TAG} file="name.pptx" action="move" slide="6" to="2"></${TAG}>`,
  "Don't put these blocks in a code fence.",
].join("\n");

// The MIME types of the presentations Nyra reads, also one attached without its file
const isPresentation = (attachment: Attachment) => /presentationml|ms-powerpoint/.test(attachment.mimeType);

export const hasAttachedPresentations = (messages: Message[]) =>
  messages.some((m) => m.attachments?.some(isPresentation));

const numberOf = (value: string | undefined) => {
  const n = Number.parseInt(value ?? "", 10);
  return Number.isInteger(n) && n >= 0 ? n : null;
};

const numbersOf = (value: string | undefined) =>
  (value ?? "")
    .split(/\D+/)
    .filter(Boolean)
    .map(Number)
    .filter((n) => n > 0);

// A slide as the model wrote it, as Rust adds it. Tables become a line per row; images aren't added.
function newSlideOf(slide: Slide): NewSlide {
  return {
    kind: slide.layout,
    title: slide.title,
    subtitle: slide.subtitle,
    paragraphs: slide.blocks.flatMap((block): NewSlide["paragraphs"] => {
      if (block.kind === "bullets") {
        return block.items.map((item) => ({
          runs: item.runs,
          level: item.level,
          bullet: item.ordered ? "number" : "bullet",
        }));
      }
      if (block.kind === "paragraph") return [{ runs: block.runs, level: 0, bullet: "none" }];
      if (block.kind === "table") {
        return block.rows.map((row) => ({
          runs: [{ text: row.filter(Boolean).join(" · "), bold: false }],
          level: 0,
          bullet: "none",
        }));
      }
      return [];
    }),
  };
}

// What one block asks for; null when it says nothing Nyra can do
export function slideEditOf(change: ParsedChange): SlideEdit | null {
  const attributes = change.attributes ?? {};
  const body = change.content ?? "";
  switch ((attributes.action ?? "").trim().toLowerCase()) {
    case "add": {
      const slides = slidesOf(body).map(newSlideOf);
      return slides.length > 0
        ? { action: "add", after: numberOf(attributes.after), like: numberOf(attributes.like) || null, slides }
        : null;
    }
    case "edit": {
      const slide = numberOf(attributes.slide);
      const replacements = blocksOf(body).map(({ search, replace }) => ({ search, replace }));
      return slide && replacements.length > 0 ? { action: "edit", slide, replacements } : null;
    }
    case "delete": {
      const slides = numbersOf(attributes.slides ?? attributes.slide);
      return slides.length > 0 ? { action: "delete", slides } : null;
    }
    case "move": {
      const slide = numberOf(attributes.slide);
      const to = numberOf(attributes.to);
      return slide && to ? { action: "move", slide, to } : null;
    }
  }
  return null;
}

const unique = (numbers: number[]) => [...new Set(numbers)].sort((a, b) => a - b);

function changesOf(edits: SlideEdit[], missing: SlideChanges["missing"]): SlideChanges {
  const of = <A extends SlideEdit["action"]>(action: A) =>
    edits.filter((e): e is Extract<SlideEdit, { action: A }> => e.action === action);
  return {
    added: of("add").reduce((sum, e) => sum + e.slides.length, 0),
    edited: unique(of("edit").map((e) => e.slide)),
    deleted: unique(of("delete").flatMap((e) => e.slides)),
    moved: unique(of("move").map((e) => e.slide)),
    missing,
  };
}

// "2, 5 y 7" in the interface's language
const listOf = (numbers: number[]) =>
  new Intl.ListFormat(i18n.language, { type: "conjunction" }).format(numbers.map(String));

// What a version changed, as the cards and the attachments panel say it
export function slideChangesSummary(changes: SlideChanges) {
  const parts = [];
  if (changes.added > 0) parts.push(i18n.t("attachments.versions.slides.added", { count: changes.added }));
  for (const kind of ["edited", "deleted", "moved"] as const) {
    const numbers = changes[kind];
    if (numbers.length > 0) {
      parts.push(i18n.t(`attachments.versions.slides.${kind}`, { count: numbers.length, slides: listOf(numbers) }));
    }
  }
  return parts;
}

function editErrorText(error: unknown, file: string) {
  const known = error as Partial<SlideEditError>;
  switch (known?.kind) {
    case "noSlide":
      return i18n.t("attachments.versions.errors.noSlide", { slide: known.slide, file });
    case "textMissing":
      return i18n.t("attachments.versions.errors.textMissing", { slide: known.slide, text: known.text, file });
    default:
      return i18n.t("attachments.versions.errors.damaged", { file });
  }
}

// The latest version of the attached presentation with that name, or why changes can't start from one
function baseOf(messages: Message[], file: string) {
  const base = latestVersion(messages, file);
  if (base?.presentation) return { base, presentation: base.presentation };
  const named = (a: Attachment) => a.name.trim().toLowerCase() === file.trim().toLowerCase();
  const attached = messages.flatMap((m) => m.attachments ?? []).some((a) => isPresentation(a) && named(a));
  return {
    error: attached
      ? i18n.t("attachments.versions.errors.presentationNotKept", { file })
      : i18n.t("attachments.versions.errors.noAttachment", { file }),
  };
}

// The new versions a reply's blocks make: one per presentation, with all its changes, each from its latest version.
// One that can't be made is kept with why, so the reply says it.
export async function makeSlideVersions(messages: Message[], parsed: ParsedChange[]) {
  const attachments: Attachment[] = [];
  const versions: SheetVersion[] = [];
  const byFile = new Map<string, { file: string; edits: SlideEdit[] }>();
  for (const change of parsed) {
    const file = change.file ?? "";
    const key = file.trim().toLowerCase();
    const entry = byFile.get(key) ?? { file, edits: [] };
    const edit = slideEditOf(change);
    if (edit) entry.edits.push(edit);
    byFile.set(key, entry);
  }
  for (const { file, edits } of byFile.values()) {
    const id = crypto.randomUUID();
    const failed = (error: string, name = file, number = 0, baseId = "") =>
      versions.push({ id, file: name, number, baseId, cells: [], cellsBefore: [], error });
    const found = baseOf([...messages, { role: "assistant", content: "", attachments }], file);
    if (!("base" in found) || !found.base) {
      failed(found.error ?? "");
      continue;
    }
    const { base, presentation } = found;
    const number = versionNumberOf(base) + 1;
    if (edits.length === 0) {
      failed(i18n.t("attachments.versions.errors.noSlideChanges", { file: base.name }), base.name, number, base.id);
      continue;
    }
    try {
      const made = await editAttachedPresentation(presentation, edits);
      attachments.push({
        id,
        kind: "text",
        name: base.name,
        mimeType: base.mimeType,
        data: made.text,
        presentation: made.presentation,
        version: { lineage: lineageOf(base), number },
      });
      const slides = changesOf(edits, made.missing);
      versions.push({ id, file: base.name, number, baseId: base.id, cells: [], cellsBefore: [], slides });
    } catch (e) {
      failed(editErrorText(e, base.name), base.name, number, base.id);
    }
  }
  return { attachments, versions };
}
