import { FileAudio, FileImage, FileSpreadsheet, FileText, Globe, type LucideIcon, Presentation } from "lucide-react";
import { currentLocale, i18n } from "@/shared/i18n/i18n";
import type { Attachment, Conversation, Message } from "@/shared/types";
import { fileTypeOf as attachmentType, isPresentationType, isSpreadsheetType } from "@/features/attachments/attachments";
import { splitReply } from "@/features/documents/documents";
import type { FolderOverview } from "./folderStorage";

// What a folder's home shows of its conversations and files

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export type DateGroup = "week" | "month" | "earlier";

// As things are remembered: this week, this month, before
export function dateGroupOf(updatedAt: number, now: number): DateGroup {
  const age = now - updatedAt;
  return age < 7 * DAY ? "week" : age < 30 * DAY ? "month" : "earlier";
}

function startOfDay(time: number) {
  const day = new Date(time);
  day.setHours(0, 0, 0, 0);
  return day.getTime();
}

// "hace 2 h", "ayer", "martes", "12 dic": short and in the interface's language
const relativeFormats = new Map<string, Intl.RelativeTimeFormat>();

export function whenLabel(updatedAt: number, now: number): string {
  const locale = currentLocale();
  let relative = relativeFormats.get(locale);
  if (!relative) {
    relative = new Intl.RelativeTimeFormat(locale, { numeric: "auto", style: "short" });
    relativeFormats.set(locale, relative);
  }
  const age = Math.max(0, now - updatedAt);
  if (age < HOUR) return relative.format(-Math.max(1, Math.round(age / 60000)), "minute");
  const days = Math.round((startOfDay(now) - startOfDay(updatedAt)) / DAY);
  if (days === 0) return relative.format(-Math.round(age / HOUR), "hour");
  if (days === 1) return relative.format(-1, "day");
  if (days < 7) return new Date(updatedAt).toLocaleDateString(locale, { weekday: "long" });
  const sameYear = new Date(updatedAt).getFullYear() === new Date(now).getFullYear();
  return new Date(updatedAt).toLocaleDateString(locale, {
    day: "numeric",
    month: "short",
    ...(!sameYear && { year: "numeric" }),
  });
}

// What fits on one line of a message: its text without Markdown marks, or the title of the document it wrote
const PREVIEW_CHARS = 140;
// Plenty for one line: a long reply being written is read again on every frame
const PREVIEW_SOURCE_CHARS = 2000;

export function previewOf(content: string): string {
  const segments = splitReply(content.slice(0, PREVIEW_SOURCE_CHARS));
  const text = segments
    .flatMap((s) => (s.kind === "text" ? [s.text] : []))
    .join(" ")
    .replace(/```[\s\S]*?(```|$)/g, " ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[#>*_`|~]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (text) return text.length > PREVIEW_CHARS ? `${text.slice(0, PREVIEW_CHARS - 1).trimEnd()}…` : text;
  const document = segments.find((s) => s.kind === "document" || s.kind === "presentation");
  if (document?.kind === "document") return i18n.t("conversations.folderHome.wroteDocument", { title: document.document.title });
  if (document?.kind === "presentation") {
    return i18n.t("conversations.folderHome.wroteDocument", { title: document.presentation.title });
  }
  return "";
}

export type FolderRow = {
  conversation: Conversation;
  updatedAt: number;
  // "Nyra: …" or "Tú: …", empty when there is nothing to show
  preview: string;
};

// A message never changes in place, so its preview is worked out once
const previews = new WeakMap<Message, string>();

function cachedPreview(message: Message) {
  let preview = previews.get(message);
  if (preview === undefined) {
    preview = message.content ? previewOf(message.content) : "";
    previews.set(message, preview);
  }
  return preview;
}

// The saved data says when each one changed and how it ended; one open here may be newer, or not saved yet
export function folderRows(conversations: Conversation[], overview: FolderOverview | null, now: number): FolderRow[] {
  const saved = new Map(overview?.conversations.map((c) => [c.id, c]) ?? []);
  return conversations.map((conversation) => {
    const stored = saved.get(conversation.id);
    const last = conversation.messages.at(-1);
    const role = last ? last.role : stored?.lastRole;
    const text = last ? last.content : (stored?.lastText ?? "");
    const said = last ? cachedPreview(last) : text ? previewOf(text) : "";
    const who = role === "assistant" ? "Nyra" : i18n.t("conversations.folderHome.you");
    return {
      conversation,
      updatedAt: stored?.updatedAt ?? now,
      preview: said ? `${who}: ${said}` : "",
    };
  });
}

export type FileType = { icon: LucideIcon; label: string };

const KINDS: readonly string[] = ["image", "text", "pdf", "audio"] satisfies Attachment["kind"][];

// Named as the chat names the same file; the icon by what it is
export function fileTypeOf(file: FolderOverview["files"][number]): FileType {
  const mimeType = file.mimeType ?? "";
  const kind = (KINDS.includes(file.kind ?? "") ? file.kind : "text") as Attachment["kind"];
  const { label } = attachmentType({ name: file.name, kind, mimeType, url: file.page ? file.name : undefined });
  if (file.page) return { icon: Globe, label };
  if (kind === "audio") return { icon: FileAudio, label };
  if (kind === "image") return { icon: FileImage, label };
  if (isPresentationType(mimeType)) return { icon: Presentation, label };
  if (isSpreadsheetType(mimeType) || /\.(xlsx?|xlsm|ods|csv)$/i.test(file.name)) return { icon: FileSpreadsheet, label };
  return { icon: FileText, label };
}
