// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoriesProposed } from "./MemoriesProposed";
import { MemoriesContext } from "./memoriesContext";
import type { useMemories } from "./useMemories";

let container: HTMLDivElement;

afterEach(() => container?.remove());

function mount(saveFromReply: (facts: string[], conversationId: string) => Promise<{ id: string; text: string }[]>) {
  const onResolve = vi.fn();
  container = document.createElement("div");
  document.body.appendChild(container);
  const value = { saveFromReply } as unknown as ReturnType<typeof useMemories>;
  act(() =>
    createRoot(container).render(
      <MemoriesContext.Provider value={value}>
        <MemoriesProposed facts={["Le gusta el té verde", "Vive en Valparaíso"]} conversationId="c1" onResolve={onResolve} />
      </MemoriesContext.Provider>,
    ),
  );
  const buttons = (i: number) => container.querySelectorAll("li")[i].querySelectorAll("button");
  return { onResolve, buttons };
}

describe("MemoriesProposed", () => {
  it("saves only what the user accepts, and drops what they discard without saving it", async () => {
    const save = vi.fn(async (facts: string[]) => facts.map((text) => ({ id: "m1", text })));
    const { onResolve, buttons } = mount(save);
    await act(async () => buttons(0)[0].click());
    expect(save).toHaveBeenCalledWith(["Le gusta el té verde"], "c1");
    expect(onResolve).toHaveBeenCalledWith("Le gusta el té verde", { id: "m1", text: "Le gusta el té verde" });
    await act(async () => buttons(1)[1].click());
    expect(save).toHaveBeenCalledTimes(1);
    expect(onResolve).toHaveBeenLastCalledWith("Vive en Valparaíso", null);
  });

  it("keeps the proposal and says why when saving fails", async () => {
    const { onResolve, buttons } = mount(async () => {
      throw new Error("disk full");
    });
    await act(async () => buttons(0)[0].click());
    expect(onResolve).not.toHaveBeenCalled();
    expect(container.querySelector("[role=alert]")?.textContent).toContain("disk full");
  });
});
