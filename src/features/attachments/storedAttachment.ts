import { invoke } from "@tauri-apps/api/core";
import type { Attachment } from "@/shared/types";

const KINDS: Attachment["kind"][] = ["image", "text", "pdf", "audio"];

// What the database holds is checked before the viewer trusts it
function isAttachment(value: unknown): value is Attachment {
  if (typeof value !== "object" || value === null) return false;
  const a = value as Record<string, unknown>;
  return (
    typeof a.id === "string" &&
    typeof a.name === "string" &&
    typeof a.mimeType === "string" &&
    typeof a.data === "string" &&
    KINDS.includes(a.kind as Attachment["kind"])
  );
}

// One attachment of a saved conversation, whole, without loading the conversation; null when it isn't there
export async function loadStoredAttachment(conversationId: string, id: string): Promise<Attachment | null> {
  const raw = await invoke<string | null>("load_attachment", { conversationId, id });
  if (!raw) return null;
  const value: unknown = JSON.parse(raw);
  return isAttachment(value) ? value : null;
}
