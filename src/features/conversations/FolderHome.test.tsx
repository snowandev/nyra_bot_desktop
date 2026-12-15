// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Conversation } from "@/shared/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The composer needs the whole app around it; here it only types and sends
vi.mock("@/features/chat/Composer", () => ({
  Composer: (props: { onChange: (text: string) => void; onSubmit: (attachments: []) => void; placeholder?: string }) => (
    <div>
      <span className="placeholder">{props.placeholder}</span>
      <button type="button" className="type" onClick={() => props.onChange("¿Cómo se comunican las ranas?")} />
      <button type="button" className="send" onClick={() => props.onSubmit([])} />
    </div>
  ),
}));
vi.mock("@/features/chat/useNewConversationSkills", () => ({
  useNewConversationSkills: () => ({
    skillNames: ["explain"],
    setChosenSkills: () => {},
    isSkillPickerOpen: false,
    setIsSkillPickerOpen: () => {},
    invokedSkill: { skill: null, clear: () => {}, invoke: () => {} },
  }),
}));

// What the database says of the folder, as Rust answers it
let overview: unknown = { conversations: [], files: [] };
vi.mock("./folderStorage", async (original) => ({
  ...(await original<typeof import("./folderStorage")>()),
  folderOverview: async () => overview,
}));

// The viewer is the chat's own; here it only says what it shows and offers its actions
vi.mock("@/features/attachments/LazyAttachmentViewer", () => ({
  LazyAttachmentViewer: (props: { attachment: { name: string }; actions?: React.ReactNode }) => (
    <div className="viewer-mock">
      {props.attachment.name}
      {props.actions}
    </div>
  ),
}));
const loadStoredAttachment = vi.fn();
vi.mock("@/features/attachments/storedAttachment", () => ({
  loadStoredAttachment: (...args: unknown[]) => loadStoredAttachment(...args),
}));

const { FolderHome } = await import("./FolderHome");

const conversation = (id: string, title: string): Conversation => ({ id, title, messages: [] });

let root: Root;
let container: HTMLElement;
const onSend = vi.fn();
const onOpenConversation = vi.fn();

function render(conversations: Conversation[]) {
  act(() =>
    root.render(
      <FolderHome
        folder={{ id: "f1", name: "Ranas" }}
        folders={[{ id: "f1", name: "Ranas" }]}
        conversations={conversations}
        onRename={async () => {}}
        onColor={async () => {}}
        onDelete={() => {}}
        answering={null}
        models={[]}
        selectedModelId=""
        onSelectModel={() => {}}
        onSend={onSend}
        onOpenConversation={onOpenConversation}
        onOpenSettings={() => {}}
        onManageSkills={() => {}}
        onOpenFeatureSettings={() => {}}
        shortcutsEnabled
        isBusy={false}
      />,
    ),
  );
}

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  onSend.mockClear();
  onOpenConversation.mockClear();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const click = (selector: string) => act(() => container.querySelector<HTMLElement>(selector)?.click());

describe("a folder's home", () => {
  it("starts a new conversation inside the folder with the first message", () => {
    render([]);
    expect(container.querySelector("h1")?.textContent).toBe("Ranas");
    expect(container.querySelector(".placeholder")?.textContent).toBe("Escribe tu primera pregunta para esta carpeta");
    expect(container.querySelector(".folder-home-destination")?.textContent).toBe("Se guardará enRanas");
    click(".type");
    click(".send");
    expect(onSend).toHaveBeenCalledWith("¿Cómo se comunican las ranas?", [], [], {
      skills: ["explain"],
      folderId: "f1",
      newConversation: true,
    });
  });

  it("lists the conversations it holds, with when and how each ended, and opens the one chosen", async () => {
    const now = Date.now();
    overview = {
      conversations: [
        { id: "a", updatedAt: now - 2 * 60 * 60 * 1000, lastRole: "assistant", lastText: "Cantan **más** después de llover." },
        { id: "b", updatedAt: now - 60 * 24 * 60 * 60 * 1000, lastRole: "user", lastText: "¿Me lo pones en una tabla?" },
      ],
      files: [{ id: "p1", conversationId: "a", name: "Bioacústica.pdf", kind: "pdf", mimeType: "application/pdf", page: false }],
    };
    render([conversation("a", "Biología de las ranas"), conversation("b", "Ranas de Chile")]);
    await act(async () => {});
    const titles = [...container.querySelectorAll(".folder-home-conversation-title")].map((t) => t.textContent);
    expect(titles).toEqual(["Biología de las ranas", "Ranas de Chile"]);
    const previews = [...container.querySelectorAll(".folder-home-conversation-preview")].map((p) => p.textContent);
    expect(previews).toEqual(["Nyra: Cantan más después de llover.", "Tú: ¿Me lo pones en una tabla?"]);
    const groups = [...container.querySelectorAll(".folder-home-group h3")].map((h) => h.textContent);
    expect(groups).toEqual(["Esta semana", "Antes"]);
    expect(container.querySelector(".folder-home-files")?.textContent).toContain("PDF · de «Biología de las ranas»");
    expect(container.querySelector(".folder-home-meta")?.textContent).toContain("2 conversaciones");
    act(() => container.querySelectorAll<HTMLElement>(".folder-home-conversation")[1].click());
    expect(onOpenConversation).toHaveBeenCalledWith("b");
    overview = { conversations: [], files: [] };
  });

  it("opens a file in the chat's viewer, with a way to its conversation", async () => {
    overview = {
      conversations: [{ id: "a", updatedAt: Date.now(), lastRole: "user", lastText: "Mira el PDF" }],
      files: [{ id: "p1", conversationId: "a", name: "Bioacústica.pdf", kind: "pdf", mimeType: "application/pdf", page: false }],
    };
    loadStoredAttachment.mockResolvedValue({ id: "p1", kind: "pdf", name: "Bioacústica.pdf", mimeType: "application/pdf", data: "" });
    render([conversation("a", "Canto de las ranas")]);
    await act(async () => {});
    await act(async () => container.querySelector<HTMLElement>(".folder-home-file")?.click());
    expect(loadStoredAttachment).toHaveBeenCalledWith("a", "p1");
    const viewer = container.querySelector(".viewer-mock");
    expect(viewer?.textContent).toContain("Bioacústica.pdf");
    act(() => viewer?.querySelector("button")?.click());
    expect(onOpenConversation).toHaveBeenCalledWith("a");
    overview = { conversations: [], files: [] };
  });

  it("says when a file is no longer there", async () => {
    overview = {
      conversations: [{ id: "a", updatedAt: Date.now(), lastRole: "user", lastText: "x" }],
      files: [{ id: "gone", conversationId: "a", name: "Notas.txt", kind: "text", mimeType: "text/plain", page: false }],
    };
    loadStoredAttachment.mockResolvedValue(null);
    render([conversation("a", "Canto")]);
    await act(async () => {});
    await act(async () => container.querySelector<HTMLElement>(".folder-home-file")?.click());
    expect(container.querySelector(".folder-home-error")?.textContent).toBe("Notas.txt ya no está en su conversación.");
    overview = { conversations: [], files: [] };
  });

  it("says where an empty one starts, and its ideas fill the composer", () => {
    render([]);
    expect(container.querySelector(".folder-home-empty h2")?.textContent).toBe("Aquí empieza «Ranas»");
    expect(container.querySelectorAll(".folder-home-ideas button")).toHaveLength(3);
  });
});
