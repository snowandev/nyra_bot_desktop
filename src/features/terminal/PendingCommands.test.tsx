// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CommandRun } from "@/shared/types";
import { PendingCommands } from "./PendingCommands";

const approveCommand = vi.hoisted(() => vi.fn());
vi.mock("./commandControl", () => ({ approveCommand }));
vi.mock("@/features/skills/skillsContext", () => ({ useSkillsContext: () => ({ skills: [] }) }));

let container: HTMLDivElement;
let root: Root;

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  approveCommand.mockClear();
});

const run = (id: string, command: string, code?: CommandRun["code"]): CommandRun => ({
  id,
  command,
  code,
  root: "/project",
  folder: "project",
  at: 0,
  n: 1,
  state: "pending",
});

function render(runs: CommandRun[]) {
  act(() => root.render(<PendingCommands runs={runs} />));
}

function mount(runs: CommandRun[]) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  render(runs);
}

const button = (name: RegExp) =>
  [...container.querySelectorAll("button")].find((b) => name.test(b.textContent ?? "")) as HTMLButtonElement;

describe("PendingCommands", () => {
  it("approves together only the commands that read, never a program or one that changes something", () => {
    const runs = [
      run("a", "git status"),
      run("b", "ls -la"),
      run("c", "find . -delete"),
      run("d", "", { language: "python", source: "print(1)", conversationId: "c1" }),
    ];
    mount(runs);
    act(() => button(/read-only|lectura/i).click());
    act(() => button(/^(Approve|Aprobar) 2$/).click());
    expect(approveCommand.mock.calls).toEqual([
      ["a", "git status", false],
      ["b", "ls -la", false],
    ]);
  });

  it("leaves out a command that arrived after the list was opened", () => {
    const first = [run("a", "git status"), run("b", "ls")];
    mount(first);
    act(() => button(/read-only|lectura/i).click());
    render([...first, run("c", "cat notes.txt")]);
    act(() => button(/^(Approve|Aprobar) 2$/).click());
    expect(approveCommand.mock.calls.map(([id]) => id)).toEqual(["a", "b"]);
  });

  it("offers no group approval when nothing only reads", () => {
    mount([run("a", "npm install"), run("b", "rm -rf build")]);
    expect(button(/read-only|lectura/i)).toBeUndefined();
  });
});
