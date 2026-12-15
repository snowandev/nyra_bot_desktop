// @vitest-environment happy-dom
import { act, useLayoutEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Conversation, Message } from "@/shared/types";

const stored = new Map<string, Message[]>();
const loads = vi.fn();

vi.mock("./conversationStorage", () => ({
  listConversations: async () => [],
  mergeWithStored: (current: Conversation[]) => current,
  loadConversationData: async (id: string) => {
    loads(id);
    return { messages: stored.get(id) ?? [] };
  },
  saveConversation: async () => {},
  deleteAllStoredConversations: async () => {},
  deleteStoredConversation: async () => {},
  renameStoredConversation: async () => {},
  setConversationFolder: async () => {},
  setConversationPinned: async () => {},
}));
vi.mock("@/features/workspace/workspaceStorage", () => ({ releaseUnusedWorkspaces: async () => [] }));

const { useConversationStorage } = await import("./useConversationStorage");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ids = ["a", "b", "c", "d", "e", "f", "g", "h"];
// What the test reads and drives, set after each render
const probe = {} as {
  storage: ReturnType<typeof useConversationStorage>;
  shown: Conversation[];
  open: (id: string) => void;
};

function Harness() {
  const [conversations, setConversations] = useState<Conversation[]>(
    ids.map((id) => ({ id, title: id, messages: [], createdAt: 0, updatedAt: 0 }) as unknown as Conversation),
  );
  const [activeId, setActiveId] = useState<string | null>(null);
  const storage = useConversationStorage(conversations, setConversations, null, activeId);
  useLayoutEffect(() => {
    probe.storage = storage;
    probe.shown = conversations;
    probe.open = setActiveId;
  }, [storage, conversations]);
  return null;
}

let root: Root;
let container: HTMLElement;

beforeEach(() => {
  stored.clear();
  loads.mockClear();
  for (const id of ids) stored.set(id, [{ role: "user", content: `Hola desde ${id}` }]);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => root.render(<Harness />));
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function openConversation(id: string) {
  await act(async () => {
    probe.open(id);
    await probe.storage.ensureLoaded(id);
  });
}

const messagesOf = (id: string) => probe.shown.find((c) => c.id === id)?.messages ?? [];

describe("conversations in memory", () => {
  it("lets go of the messages of those not opened for a while, and reads them again when opened", async () => {
    for (const id of ids) await openConversation(id);
    expect(messagesOf("a")).toEqual([]);
    expect(messagesOf("c")).toEqual([]);
    for (const id of ["d", "e", "f", "g", "h"]) expect(messagesOf(id)).toHaveLength(1);
    await openConversation("a");
    expect(messagesOf("a")).toEqual([{ role: "user", content: "Hola desde a" }]);
    expect(loads.mock.calls.filter(([id]) => id === "a")).toHaveLength(2);
  });

  it("keeps one with a command still waiting for the user", async () => {
    stored.set("a", [
      { role: "user", content: "Instala" },
      { role: "assistant", content: "", commands: [{ id: "r", command: "npm i", state: "pending" }] } as unknown as Message,
    ]);
    for (const id of ids) await openConversation(id);
    expect(messagesOf("a")).toHaveLength(2);
    expect(messagesOf("b")).toEqual([]);
  });
});
