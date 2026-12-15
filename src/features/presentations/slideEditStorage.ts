import { invoke } from "@tauri-apps/api/core";
import type { TextRun } from "./presentations";

export type NewSlide = {
  kind: "cover" | "section" | "content";
  title: string;
  subtitle: string;
  paragraphs: { runs: TextRun[]; level: number; bullet: "none" | "bullet" | "number" }[];
};

// Slides by their number in the version the changes start from
export type SlideEdit =
  | { action: "add"; after: number | null; like: number | null; slides: NewSlide[] }
  | { action: "edit"; slide: number; replacements: { search: string; replace: string }[] }
  | { action: "delete"; slides: number[] }
  | { action: "move"; slide: number; to: number };

// Why a version couldn't be made, as Rust says it
export type SlideEditError =
  | { kind: "damaged" }
  | { kind: "noSlide"; slide: number }
  | { kind: "textMissing"; slide: number; text: string };

// missing: text to replace that wasn't on its slide; the other changes were made
type PresentationVersion = { presentation: string; text: string; missing: { slide: number; text: string }[] };

// The attached file (base64) never changes: the edits make a new one
export const editAttachedPresentation = (presentation: string, edits: SlideEdit[]) =>
  invoke<PresentationVersion>("edit_attached_presentation", { presentation, edits });
